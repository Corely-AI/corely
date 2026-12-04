import {
  MAX_POSTED_MONEY_AMOUNT,
  VIETNAMESE_VAT_PILOT_END_EXCLUSIVE,
  VIETNAMESE_VAT_PILOT_START,
  VIETNAMESE_VAT_RULE_VERSION,
  type TaxBreakdownDto,
  type TaxCodeKind,
  type VietnameseVatClassification,
} from "@corely/contracts";
import { ValidationError } from "@corely/kernel";
import type {
  ApplyRulesParams,
  JurisdictionPack,
} from "../../../domain/ports/jurisdiction-pack.port";

const rateByTreatment: Record<
  VietnameseVatClassification["treatment"],
  { kind: TaxCodeKind; rateBps: number }
> = {
  STANDARD: { kind: "STANDARD", rateBps: 1000 },
  TEMPORARY_REDUCED: { kind: "REDUCED", rateBps: 800 },
  EXEMPT: { kind: "EXEMPT", rateBps: 0 },
};

function checkedAmount(amount: bigint): number {
  if (amount < 0n || amount > BigInt(MAX_POSTED_MONEY_AMOUNT)) {
    throw new ValidationError("The VND tax calculation exceeded the supported amount.");
  }
  return Number(amount);
}

export class VietnameseVatPilotPack implements JurisdictionPack {
  readonly code = "VN";
  readonly packId = VIETNAMESE_VAT_RULE_VERSION;

  async getRateBps(): Promise<number> {
    throw new ValidationError("Select an accountant-reviewed Vietnamese VAT classification.");
  }

  async applyRules(params: ApplyRulesParams): Promise<TaxBreakdownDto> {
    const operation = params.vietnamVat;
    if (
      !operation ||
      params.currency !== "VND" ||
      params.regime !== "STANDARD_VAT" ||
      params.customer?.country !== "VN" ||
      operation.taxDate < VIETNAMESE_VAT_PILOT_START ||
      operation.taxDate >= VIETNAMESE_VAT_PILOT_END_EXCLUSIVE ||
      operation.profile.ruleVersion !== this.packId
    ) {
      throw new ValidationError(
        "Vietnamese VAT requires a reviewed domestic VND pilot transaction."
      );
    }

    const classifications = new Map(
      operation.profile.classifications.map((item) => [item.id, item])
    );
    const usedClassifications = new Map<string, VietnameseVatClassification>();
    const totalsByKind: TaxBreakdownDto["totalsByKind"] = {};
    let subtotal = 0n;
    let taxTotal = 0n;

    const lines = params.lines.map((line) => {
      const classification = line.vietnamVatClassificationId
        ? classifications.get(line.vietnamVatClassificationId)
        : undefined;
      if (!classification || line.taxCodeId) {
        throw new ValidationError(
          "Select an accountant-reviewed Vietnamese VAT classification for each line."
        );
      }
      if (!Number.isSafeInteger(line.netAmountCents) || line.netAmountCents < 0) {
        throw new ValidationError("Vietnamese VAT amounts must be whole đồng.");
      }
      usedClassifications.set(classification.id, classification);
      const { kind, rateBps } = rateByTreatment[classification.treatment];
      const net = BigInt(line.netAmountCents);
      const tax = (net * BigInt(rateBps) + 5000n) / 10000n;
      const gross = net + tax;
      subtotal += net;
      taxTotal += tax;
      const previous = totalsByKind[kind];
      totalsByKind[kind] = {
        rateBps,
        netAmountCents: checkedAmount(BigInt(previous?.netAmountCents ?? 0) + net),
        taxAmountCents: checkedAmount(BigInt(previous?.taxAmountCents ?? 0) + tax),
        grossAmountCents: checkedAmount(BigInt(previous?.grossAmountCents ?? 0) + gross),
      };
      return {
        lineId: line.id,
        vietnamVatClassificationId: classification.id,
        kind,
        rateBps,
        netAmountCents: line.netAmountCents,
        taxAmountCents: checkedAmount(tax),
        grossAmountCents: checkedAmount(gross),
      };
    });

    return {
      subtotalAmountCents: checkedAmount(subtotal),
      taxTotalAmountCents: checkedAmount(taxTotal),
      totalAmountCents: checkedAmount(subtotal + taxTotal),
      roundingMode: "PER_LINE",
      lines,
      totalsByKind,
      flags: { needsReverseChargeNote: false, isSmallBusinessNoVatCharged: false },
      vietnamVat: {
        profileId: operation.id,
        taxDate: operation.taxDate,
        legalEntityId: operation.profile.legalEntityId,
        method: operation.profile.method,
        ruleVersion: operation.profile.ruleVersion,
        reviewedBy: operation.profile.reviewedBy,
        reviewedAt: operation.profile.reviewedAt,
        classifications: [...usedClassifications.values()],
      },
    };
  }
}
