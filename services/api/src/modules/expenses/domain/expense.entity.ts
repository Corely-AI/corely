import type { ExpenseDeductibilityResult, ExpenseDeductibilityMeta } from "@corely/contracts";

export type ExpenseStatus = "DRAFT" | "SUBMITTED" | "APPROVED" | "REJECTED" | "PAID";

export class Expense {
  readonly loadedStatus: ExpenseStatus;
  readonly loadedArchivedAt: Date | null;
  constructor(
    public readonly id: string,
    public readonly tenantId: string,
    public status: ExpenseStatus,
    public merchant: string,
    public totalCents: number,
    public taxAmountCents: number | null,
    public currency: string,
    public category: string | null,
    public issuedAt: Date,
    public readonly createdByUserId: string,
    public readonly createdAt: Date,
    public archivedAt: Date | null = null,
    public archivedByUserId: string | null = null,
    public custom: Record<string, unknown> | null = null,
    // DE deductibility (computed on create/update)
    public deductiblePercent: number | null = null,
    public deductibleAmountCents: number | null = null,
    public nonDeductibleAmountCents: number | null = null,
    public deductibilityRuleKind: string | null = null,
    public deductibilityMeta: Record<string, unknown> | null = null
  ) {
    this.loadedStatus = status;
    this.loadedArchivedAt = archivedAt;
  }

  archive(now: Date, userId: string) {
    if (this.archivedAt) {
      return;
    }
    this.archivedAt = now;
    this.archivedByUserId = userId;
  }

  unarchive() {
    this.archivedAt = null;
    this.archivedByUserId = null;
  }

  update(data: {
    merchant?: string;
    totalCents?: number;
    taxAmountCents?: number | null;
    currency?: string;
    category?: string | null;
    issuedAt?: Date;
    custom?: Record<string, unknown> | null;
  }) {
    if (data.merchant !== undefined) {
      this.merchant = data.merchant;
    }
    if (data.totalCents !== undefined) {
      this.totalCents = data.totalCents;
    }
    if (data.taxAmountCents !== undefined) {
      this.taxAmountCents = data.taxAmountCents;
    }
    if (data.currency !== undefined) {
      this.currency = data.currency;
    }
    if (data.category !== undefined) {
      this.category = data.category;
    }
    if (data.issuedAt !== undefined) {
      this.issuedAt = data.issuedAt;
    }
    if (data.custom !== undefined) {
      this.custom = data.custom;
    }
  }

  updateStatus(newStatus: ExpenseStatus) {
    this.status = newStatus;
  }

  /** Apply computed DE deductibility result to this entity. */
  applyDeductibility(result: ExpenseDeductibilityResult) {
    this.deductiblePercent = result.deductiblePercent;
    this.deductibleAmountCents = result.deductibleAmountCents;
    this.nonDeductibleAmountCents = result.nonDeductibleAmountCents;
    this.deductibilityRuleKind = result.ruleKind ?? null;
    this.deductibilityMeta = (result.meta as Record<string, unknown> | null) ?? null;
  }

  /** Expose deductibility as a contract DTO slice. */
  toDeductibilityResult(): ExpenseDeductibilityResult {
    return {
      deductiblePercent: this.deductiblePercent,
      deductibleAmountCents: this.deductibleAmountCents,
      nonDeductibleAmountCents: this.nonDeductibleAmountCents,
      ruleKind: (this.deductibilityRuleKind as ExpenseDeductibilityResult["ruleKind"]) ?? null,
      meta: (this.deductibilityMeta as Record<string, unknown> | null) ?? null,
    };
  }

  /** Extract ExpenseDeductibilityMeta stored in custom JSON. */
  static extractDeductibilityMeta(
    custom: Record<string, unknown> | null
  ): ExpenseDeductibilityMeta | null {
    if (!custom) {
      return null;
    }
    const dm = custom.deductibilityMeta;
    if (!dm || typeof dm !== "object") {
      return null;
    }
    return dm as ExpenseDeductibilityMeta;
  }
}
