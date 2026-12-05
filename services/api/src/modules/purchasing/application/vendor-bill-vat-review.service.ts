import { createHash } from "node:crypto";
import { z } from "zod";
import { Inject, Injectable } from "@nestjs/common";
import { EXT_KV_PORT, type ExtKvPort } from "@corely/data";
import {
  VendorBillVatReviewSchema,
  type GetVendorBillVatReviewOutput,
  type RecordVendorBillVatReviewInput,
  type VendorBillVatReview,
} from "@corely/contracts";
import {
  AUDIT_PORT,
  ConflictError,
  ForbiddenError,
  NotFoundError,
  ValidationError,
  type AuditPort,
  type TransactionContext,
  type UseCaseContext,
} from "@corely/kernel";
import { WORKSPACE_REPOSITORY_PORT, type WorkspaceRepositoryPort } from "../../workspaces/public";
import {
  VIETNAMESE_VAT_PROFILE_READ_PORT,
  type VietnameseVatProfileReadPort,
} from "../../tax/public";
import { CLOCK_PORT_TOKEN, type ClockPort } from "../../../shared/ports/clock.port";
import { reviewVietnameseInputVat } from "../domain/vendor-bill-vat-review";
import {
  VENDOR_BILL_VAT_BASIS,
  type BillVatBasis,
  type BillVatScope,
  type VendorBillVatBasisPort,
} from "./ports/vendor-bill-vat-basis.port";

const StoredReviewSchema = z.object({
  review: VendorBillVatReviewSchema,
  fingerprint: z.string(),
  basis: z.string(),
});

@Injectable()
export class VendorBillVatReviewService {
  constructor(
    @Inject(VENDOR_BILL_VAT_BASIS) private readonly bills: VendorBillVatBasisPort,
    @Inject(EXT_KV_PORT) private readonly storage: ExtKvPort,
    @Inject(WORKSPACE_REPOSITORY_PORT)
    private readonly workspaces: Pick<WorkspaceRepositoryPort, "getWorkspaceByIdWithLegalEntity">,
    @Inject(VIETNAMESE_VAT_PROFILE_READ_PORT)
    private readonly vatProfiles: VietnameseVatProfileReadPort,
    @Inject(AUDIT_PORT) private readonly audit: AuditPort,
    @Inject(CLOCK_PORT_TOKEN) private readonly clock: ClockPort
  ) {}

  async get(
    billId: string,
    context: UseCaseContext,
    tx?: TransactionContext
  ): Promise<GetVendorBillVatReviewOutput> {
    const scope = await this.requireScope(billId, context);
    const bill = this.requireBill(await this.bills.read(scope, tx));
    await this.requireVatProfile(scope, bill.taxDate);
    const stored = await this.storage.get(this.key(scope), tx);
    const record = stored ? StoredReviewSchema.parse(stored.value) : null;
    return {
      review: record?.review ?? null,
      stale: record !== null && record.basis !== bill.fingerprint,
    };
  }

  async record(
    billId: string,
    input: RecordVendorBillVatReviewInput,
    context: UseCaseContext
  ): Promise<VendorBillVatReview> {
    const scope = await this.requireScope(billId, context);
    const nonDeductibleVatMinor = reviewVietnameseInputVat(input);
    const key = this.key(scope);
    const fingerprint = createHash("sha256")
      .update(JSON.stringify([scope.userId, input.expectedBillRevision, input]))
      .digest("hex");
    const receiptKey = { ...key, key: `${key.key}:receipt:${fingerprint}` };
    return this.bills.withBill(scope, async (basis, tx) => {
      const bill = this.requireBill(basis);
      const revision = bill.updatedAt.toISOString();
      const receipt = await this.storage.get(receiptKey, tx);
      if (receipt) {
        return VendorBillVatReviewSchema.parse(receipt.value);
      }
      const stored = await this.storage.get(key, tx);
      const previous = stored ? StoredReviewSchema.parse(stored.value) : null;
      if (previous?.fingerprint === fingerprint) {
        return previous.review;
      }
      if (bill.amountScale !== 0) {
        throw new ValidationError("New supplier VAT decisions require whole-đồng amounts.");
      }
      if (bill.status !== "DRAFT" && bill.status !== "APPROVED") {
        throw new ConflictError("The supplier VAT decision is fixed after posting.");
      }
      if (revision !== input.expectedBillRevision) {
        throw new ConflictError("The supplier bill changed. Reload the evidence before review.");
      }
      if (bill.grossMinor !== input.invoiceGrossMinor) {
        throw new ValidationError("The supplier invoice gross must match the bill total.");
      }
      const version = previous?.review.version ?? 0;
      if (input.expectedVersion !== version) {
        throw new ConflictError(
          "The supplier VAT review changed. Reload it before recording a new decision."
        );
      }
      const vatProfileId = await this.requireVatProfile(scope, bill.taxDate);
      const review = VendorBillVatReviewSchema.parse({
        ...input,
        vendorBillId: scope.billId,
        supplierPartyId: bill.supplierPartyId,
        taxDate: bill.taxDate,
        billRevision: revision,
        currency: "VND",
        ruleVersion: "VN-input-VAT-2026-11",
        vatProfileId,
        version: version + 1,
        nonDeductibleVatMinor,
        reviewedBy: scope.userId,
        reviewedAt: this.clock.now().toISOString(),
      });
      await this.storage.set(
        { ...key, value: { review, fingerprint, basis: bill.fingerprint } },
        tx
      );
      await this.storage.set({ ...receiptKey, value: review }, tx);
      await this.audit.log(
        {
          tenantId: scope.tenantId,
          userId: scope.userId,
          action: "purchasing.vendor-bill.vietnamese-vat-reviewed",
          entityType: "VendorBill",
          entityId: scope.billId,
          metadata: {
            ...review,
            workspaceId: scope.workspaceId,
            legalEntityId: scope.legalEntityId,
          },
        },
        tx
      );
      return review;
    });
  }

  private key(scope: BillVatScope & { legalEntityId: string }) {
    return {
      tenantId: scope.tenantId,
      moduleId: "purchasing",
      scope: `vendor-bill:${scope.billId}`,
      key: `vn-input-vat:${scope.legalEntityId}`,
    };
  }

  private async requireVatProfile(
    scope: BillVatScope & { legalEntityId: string },
    taxDate: string
  ) {
    const config = await this.vatProfiles.getProfile(
      scope.tenantId,
      scope.workspaceId,
      new Date(`${taxDate}T00:00:00+07:00`)
    );
    if (config?.profile.legalEntityId !== scope.legalEntityId) {
      throw new ForbiddenError(
        "The legal entity has no confirmed Vietnamese VAT profile for this date."
      );
    }
    return config.id;
  }

  private async requireScope(billId: string, context: UseCaseContext) {
    const { tenantId, workspaceId, userId } = context;
    if (!tenantId || !workspaceId || !userId) {
      throw new ForbiddenError("An authenticated workspace is required for supplier VAT review.");
    }
    const workspace = await this.workspaces.getWorkspaceByIdWithLegalEntity(tenantId, workspaceId);
    const entity = workspace?.legalEntity;
    if (
      workspace?.tenantId !== tenantId ||
      entity?.countryCode !== "VN" ||
      entity.currency !== "VND" ||
      entity.tenantId !== tenantId ||
      workspace.legalEntityId !== entity.id
    ) {
      throw new ForbiddenError(
        "Vietnamese supplier VAT review requires a VND workspace in Vietnam."
      );
    }
    return { tenantId, workspaceId, userId, billId, legalEntityId: entity.id };
  }

  private requireBill(bill: BillVatBasis | null) {
    if (!bill) {
      throw new NotFoundError("Supplier bill not found.");
    }
    const taxDate = bill.billDate?.toISOString().slice(0, 10);
    if (
      !taxDate ||
      taxDate < "2026-11-01" ||
      taxDate > "2026-12-31" ||
      !bill.billNumber ||
      !bill.supplierPartyId ||
      bill.currency !== "VND" ||
      bill.status === "VOID"
    ) {
      throw new ValidationError(
        "Review requires a dated VND supplier invoice in the confirmed pilot window."
      );
    }
    const { supplierPartyId, billNumber, grossMinor, updatedAt } = bill;
    const lineEvidence = bill.lines
      .map(({ description, quantity, unitCostMinor, category, glAccountId, taxCode }) =>
        JSON.stringify([description, quantity, unitCostMinor, category, glAccountId, taxCode])
      )
      .sort();
    const fingerprint = createHash("sha256")
      .update(JSON.stringify([supplierPartyId, billNumber, taxDate, grossMinor, lineEvidence]))
      .digest("hex");
    return {
      updatedAt,
      supplierPartyId,
      taxDate,
      grossMinor,
      fingerprint,
      status: bill.status,
      amountScale: bill.amountScale,
    };
  }
}
