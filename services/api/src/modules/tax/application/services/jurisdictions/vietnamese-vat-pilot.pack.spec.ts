import { describe, expect, it, vi } from "vitest";
import {
  MAX_POSTED_MONEY_AMOUNT,
  TaxBreakdownDtoSchema,
  VIETNAMESE_VAT_RULE_VERSION,
  type CalculateTaxInput,
  type VietnameseVatProfile,
} from "@corely/contracts";
import { TaxEngineService } from "../tax-engine.service";
import { InMemoryJurisdictionPackRegistry } from "../../../domain/ports/jurisdiction-pack-registry.port";
import { InMemoryTaxProfileRepo } from "../../../testkit/fakes/in-memory-tax-profile-repo";
import { VietnameseVatPilotPack } from "./vietnamese-vat-pilot.pack";

const profile: VietnameseVatProfile = {
  legalEntityId: "vn-entity-fixture",
  method: "DEDUCTION",
  ruleVersion: VIETNAMESE_VAT_RULE_VERSION,
  reviewedBy: "fixture-accountant",
  reviewedAt: "2026-11-01T03:00:00.000Z",
  classifications: [
    {
      id: "serv-8",
      label: "Approved eligible fixture",
      treatment: "TEMPORARY_REDUCED",
      legalBasis: "NQ 204/2025/QH15; fixture",
    },
    {
      id: "serv-10",
      label: "Approved standard fixture",
      treatment: "STANDARD",
      legalBasis: "Art. 9; fixture",
    },
    {
      id: "serv-kct",
      label: "Approved exempt fixture",
      treatment: "EXEMPT",
      legalBasis: "Art. 5; fixture",
    },
  ],
};

const input: CalculateTaxInput = {
  currency: "VND",
  jurisdiction: "VN",
  documentDate: "2026-11-15T04:00:00.000Z",
  legalEntityId: profile.legalEntityId,
  customer: { country: "VN", isBusiness: true },
  lines: [
    { id: "eligible", qty: 1, netAmountCents: 1_000_007, vietnamVatClassificationId: "serv-8" },
    { id: "standard", qty: 1, netAmountCents: 40_005, vietnamVatClassificationId: "serv-10" },
    { id: "exempt", qty: 1, netAmountCents: 5, vietnamVatClassificationId: "serv-kct" },
  ],
};

function setup() {
  const repository = new InMemoryTaxProfileRepo();
  const registry = new InMemoryJurisdictionPackRegistry();
  registry.register(new VietnameseVatPilotPack());
  const getProfile = vi.fn(async () => ({ id: "approved-profile", profile }));
  return {
    service: new TaxEngineService(repository, registry, { getProfile }),
    getProfile,
  };
}

describe("Vietnamese VAT service pilot", () => {
  it("applies explicit reviewed categories and snapshots the local date and whole-dong totals", async () => {
    const { service, getProfile } = setup();
    const result = await service.calculate(input, "workspace-vn", {
      invoiceIssuance: true,
      tenantId: "tenant-vn",
      vietnamVatInvoiceDate: "2026-11-15",
    });
    expect(getProfile).toHaveBeenCalledWith(
      "tenant-vn",
      "workspace-vn",
      new Date(input.documentDate)
    );
    expect(TaxBreakdownDtoSchema.parse(result)).toMatchObject({
      subtotalAmountCents: 1_040_017,
      taxTotalAmountCents: 84_002,
      totalAmountCents: 1_124_019,
      lines: [
        {
          kind: "REDUCED",
          rateBps: 800,
          taxAmountCents: 80_001,
          vietnamVatClassificationId: "serv-8",
        },
        { kind: "STANDARD", rateBps: 1000, taxAmountCents: 4001 },
        { kind: "EXEMPT", rateBps: 0, taxAmountCents: 0 },
      ],
      vietnamVat: {
        profileId: "approved-profile",
        ruleVersion: VIETNAMESE_VAT_RULE_VERSION,
        taxDate: "2026-11-15",
        classifications: profile.classifications,
      },
    });
  });

  it("blocks stale rules at midnight on New Year in Vietnam", async () => {
    const { service } = setup();
    const options = { tenantId: "tenant-vn" };
    await expect(
      service.calculate(
        { ...input, documentDate: "2026-12-31T16:59:59.999Z" },
        "workspace-vn",
        options
      )
    ).resolves.toMatchObject({ vietnamVat: { taxDate: "2026-12-31" } });
    await expect(
      service.calculate(
        { ...input, documentDate: "2026-12-31T17:00:00.000Z" },
        "workspace-vn",
        options
      )
    ).rejects.toThrow("domestic VND pilot");
  });

  it("does not default unreviewed, zero-rated export or mismatched-country lines", async () => {
    const { service } = setup();
    const options = { tenantId: "tenant-vn" };
    for (const id of [undefined, "export-zero", "not-reviewed"]) {
      await expect(
        service.calculate(
          { ...input, lines: [{ ...input.lines[0], vietnamVatClassificationId: id }] },
          "workspace-vn",
          options
        )
      ).rejects.toThrow("accountant-reviewed");
    }
    await expect(
      service.calculate(
        { ...input, customer: { country: "DE", isBusiness: true } },
        "workspace-vn",
        options
      )
    ).rejects.toThrow("domestic VND pilot");
  });

  it("rejects entity mismatch, implicit tax dates for issuance and unsafe resulting amounts", async () => {
    const { service } = setup();
    const options = { tenantId: "tenant-vn" };
    await expect(
      service.calculate({ ...input, legalEntityId: "other-company" }, "workspace-vn", options)
    ).rejects.toThrow("No reviewed Vietnamese VAT configuration");
    await expect(
      service.calculate(input, "workspace-vn", { ...options, invoiceIssuance: true })
    ).rejects.toThrow("explicit Vietnamese tax date");
    await expect(
      service.calculate(
        { ...input, lines: [{ ...input.lines[0], netAmountCents: MAX_POSTED_MONEY_AMOUNT }] },
        "workspace-vn",
        options
      )
    ).rejects.toThrow("exceeded the supported amount");
  });
});
