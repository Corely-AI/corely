import { ConflictError, ValidationError, type LocalDate } from "@corely/kernel";
import { calculateVendorBillTotals } from "./totals";
import type {
  VendorBillLineItem,
  VendorBillProps,
  VendorBillStatus,
  BillPayment,
} from "./purchasing.types";
import { activeBillPayments } from "./purchasing.types";

export class VendorBillAggregate {
  id: string;
  tenantId: string;
  readonly workspaceId: string | null;
  readonly sourceFilename: string | null;
  readonly supplierInvoiceOrigin: VendorBillProps["supplierInvoiceOrigin"];
  billNumber: string | null;
  internalBillRef: string | null;
  status: VendorBillStatus;
  supplierPartyId: string | null;
  supplierContactPartyId: string | null;
  billDate: LocalDate | null;
  dueDate: LocalDate | null;
  currency: string | null;
  amountScale: 0 | null;
  pendingWholeDongBasis: boolean;
  paymentTerms: string | null;
  notes: string | null;
  lineItems: VendorBillLineItem[];
  payments: BillPayment[];
  totals: VendorBillProps["totals"];
  createdAt: Date;
  updatedAt: Date;
  readonly loadedUpdatedAt: Date;
  approvedAt: Date | null;
  postedAt: Date | null;
  voidedAt: Date | null;
  purchaseOrderId: string | null;
  postedJournalEntryId: string | null;
  possibleDuplicateOfBillId: string | null;
  duplicateScore: number | null;

  constructor(props: VendorBillProps & { payments?: BillPayment[] }) {
    this.id = props.id;
    this.tenantId = props.tenantId;
    this.workspaceId = props.workspaceId ?? null;
    this.sourceFilename = props.sourceFilename ?? null;
    this.supplierInvoiceOrigin = props.supplierInvoiceOrigin;
    this.billNumber = props.billNumber;
    this.internalBillRef = props.internalBillRef ?? null;
    this.status = props.status;
    this.supplierPartyId = props.supplierPartyId;
    this.supplierContactPartyId = props.supplierContactPartyId ?? null;
    this.billDate = props.billDate;
    this.dueDate = props.dueDate;
    this.currency = props.currency;
    this.amountScale = props.amountScale ?? null;
    this.pendingWholeDongBasis = props.pendingWholeDongBasis ?? false;
    this.paymentTerms = props.paymentTerms ?? null;
    this.notes = props.notes ?? null;
    this.lineItems = props.lineItems;
    this.payments = props.payments ?? [];
    this.totals = props.totals;
    this.createdAt = props.createdAt;
    this.updatedAt = props.updatedAt;
    this.loadedUpdatedAt = props.updatedAt;
    this.approvedAt = props.approvedAt ?? null;
    this.postedAt = props.postedAt ?? null;
    this.voidedAt = props.voidedAt ?? null;
    this.purchaseOrderId = props.purchaseOrderId ?? null;
    this.postedJournalEntryId = props.postedJournalEntryId ?? null;
    this.possibleDuplicateOfBillId = props.possibleDuplicateOfBillId ?? null;
    this.duplicateScore = props.duplicateScore ?? null;
  }

  static createDraft(params: {
    id: string;
    tenantId: string;
    workspaceId?: string;
    sourceFilename?: string;
    supplierPartyId: string | null;
    supplierContactPartyId?: string | null;
    billNumber?: string | null;
    internalBillRef?: string | null;
    billDate: LocalDate | null;
    dueDate: LocalDate | null;
    currency: string | null;
    amountScale?: 0;
    paymentTerms?: string | null;
    notes?: string | null;
    lineItems: VendorBillLineItem[];
    purchaseOrderId?: string | null;
    now: Date;
  }): VendorBillAggregate {
    const totals = calculateVendorBillTotals(params.lineItems, [], params.amountScale);
    return new VendorBillAggregate({
      id: params.id,
      tenantId: params.tenantId,
      workspaceId: params.workspaceId,
      sourceFilename: params.sourceFilename,
      billNumber: params.billNumber ?? null,
      internalBillRef: params.internalBillRef ?? null,
      status: "DRAFT",
      supplierPartyId: params.supplierPartyId,
      supplierContactPartyId: params.supplierContactPartyId ?? null,
      billDate: params.billDate,
      dueDate: params.dueDate,
      currency: params.currency,
      amountScale: params.amountScale,
      paymentTerms: params.paymentTerms ?? null,
      notes: params.notes ?? null,
      lineItems: params.lineItems,
      totals,
      createdAt: params.now,
      updatedAt: params.now,
      approvedAt: null,
      postedAt: null,
      voidedAt: null,
      purchaseOrderId: params.purchaseOrderId ?? null,
      postedJournalEntryId: null,
      possibleDuplicateOfBillId: null,
      duplicateScore: null,
    });
  }

  updateHeader(
    patch: Partial<
      Pick<
        VendorBillProps,
        | "supplierPartyId"
        | "supplierContactPartyId"
        | "billNumber"
        | "internalBillRef"
        | "billDate"
        | "dueDate"
        | "currency"
        | "paymentTerms"
        | "notes"
        | "purchaseOrderId"
      >
    >,
    now: Date
  ) {
    this.ensureDraft();
    const origin = this.supplierInvoiceOrigin;
    if (
      origin &&
      ((patch.supplierPartyId !== undefined &&
        patch.supplierPartyId !== this.supplierPartyId &&
        patch.supplierPartyId !== origin.supplierPartyId) ||
        (patch.purchaseOrderId !== undefined &&
          patch.purchaseOrderId !== this.purchaseOrderId &&
          patch.purchaseOrderId !== origin.purchaseOrderId))
    ) {
      throw new ValidationError(
        "A supplier-submitted bill must stay linked to its supplier and purchase order."
      );
    }
    if (patch.supplierPartyId !== undefined) {
      this.supplierPartyId = patch.supplierPartyId;
    }
    if (patch.supplierContactPartyId !== undefined) {
      this.supplierContactPartyId = patch.supplierContactPartyId ?? null;
    }
    if (patch.billNumber !== undefined) {
      this.billNumber = patch.billNumber ?? null;
    }
    if (patch.internalBillRef !== undefined) {
      this.internalBillRef = patch.internalBillRef ?? null;
    }
    if (patch.billDate !== undefined) {
      this.billDate = patch.billDate;
    }
    if (patch.dueDate !== undefined) {
      this.dueDate = patch.dueDate;
    }
    if (patch.currency !== undefined) {
      if (this.amountScale === 0 && patch.currency !== "VND") {
        throw new ValidationError("The currency is fixed for a whole-đồng supplier bill.");
      }
      this.currency = patch.currency;
      if (patch.currency) {
        this.pendingWholeDongBasis = false;
      }
    }
    if (patch.paymentTerms !== undefined) {
      this.paymentTerms = patch.paymentTerms ?? null;
    }
    if (patch.notes !== undefined) {
      this.notes = patch.notes ?? null;
    }
    if (patch.purchaseOrderId !== undefined) {
      this.purchaseOrderId = patch.purchaseOrderId ?? null;
    }
    this.touch(now);
  }

  replaceLineItems(lineItems: VendorBillLineItem[], now: Date) {
    this.ensureDraft();
    this.lineItems = lineItems;
    this.recalculateTotals();
    this.touch(now);
  }

  useWholeDong(now: Date) {
    this.ensureDraft();
    if (this.currency !== "VND") {
      throw new ValidationError("Whole đồng requires the VND currency.");
    }
    this.amountScale = 0;
    this.pendingWholeDongBasis = false;
    this.recalculateTotals();
    this.touch(now);
  }

  retainPendingWholeDongBasis(now: Date) {
    this.ensureDraft();
    if (!this.sourceFilename || this.currency !== null) {
      throw new ValidationError(
        "Only an imported draft without a currency can retain a pending basis."
      );
    }
    this.pendingWholeDongBasis = true;
    this.touch(now);
  }

  assertApprovable() {
    this.ensureDraft();
    if (!this.supplierPartyId || !this.billDate || !this.dueDate || !this.currency) {
      throw new Error("Supplier, bill date, due date and currency are required");
    }
    if (this.sourceFilename && this.lineItems.some((line) => !line.description.trim())) {
      throw new Error("A description is required for each line item");
    }
    if (!this.lineItems.length || this.totals.totalCents <= 0) {
      throw new Error("Vendor bill must have at least one line item with total > 0");
    }
  }

  approve(approvedAt: Date, now: Date) {
    this.assertApprovable();
    this.status = "APPROVED";
    this.approvedAt = approvedAt;
    this.touch(now);
  }

  post(postedAt: Date, now: Date) {
    if (this.status !== "APPROVED") {
      throw new Error("Only approved vendor bills can be posted");
    }
    this.status = "POSTED";
    this.postedAt = postedAt;
    this.touch(now);
  }

  void(voidedAt: Date, now: Date) {
    if (this.status === "POSTED" || this.status === "PAID" || this.status === "PARTIALLY_PAID") {
      throw new Error("Posted or paid vendor bills cannot be voided in v1");
    }
    this.status = "VOID";
    this.voidedAt = voidedAt;
    this.touch(now);
  }

  /**
   * Voids a posted bill whose journal has been reversed. Every payment must have been reversed
   * first; reversed payments stay on the bill for the audit trail.
   */
  voidPostedByReversal(voidedAt: Date, now: Date) {
    if (this.status !== "POSTED" || this.hasActivePayments()) {
      throw new Error("Only posted vendor bills without payments can be corrected by reversal");
    }
    this.status = "VOID";
    this.voidedAt = voidedAt;
    this.touch(now);
  }

  addPayment(payment: BillPayment, now: Date) {
    if (
      this.status !== "POSTED" &&
      (this.status !== "PARTIALLY_PAID" || this.allowsExternalSettlement)
    ) {
      throw new Error("Payments can only be recorded on posted vendor bills");
    }
    this.applyPayment(payment, now);
  }

  get allowsExternalSettlement(): boolean {
    return Boolean(
      this.workspaceId &&
      this.currency &&
      this.amountScale !== 0 &&
      !this.postedAt &&
      !this.postedJournalEntryId &&
      this.payments.every(({ journalEntryId }) => !journalEntryId) &&
      ["APPROVED", "PARTIALLY_PAID", "PAID"].includes(this.status)
    );
  }

  addExternalPayment(payment: BillPayment, now: Date) {
    if (!this.allowsExternalSettlement || !payment.reference || payment.journalEntryId) {
      throw new ValidationError(
        "External payments require an unposted approved bill and a confirmation reference"
      );
    }
    if (
      payment.currency !== this.currency ||
      !Number.isSafeInteger(payment.amountCents) ||
      payment.amountCents <= 0 ||
      payment.amountCents > this.totals.dueCents
    ) {
      throw new ValidationError(
        "The payment must use the bill currency and fit its remaining balance"
      );
    }
    if (
      activeBillPayments(this.payments).some(({ reference }) => reference === payment.reference)
    ) {
      throw new ConflictError("This payment confirmation has already been recorded on the bill");
    }
    this.applyPayment(payment, now);
  }

  private applyPayment(payment: BillPayment, now: Date) {
    this.payments = [...this.payments, payment];
    this.recalculateTotals();
    if (this.totals.dueCents <= 0) {
      this.status = "PAID";
    } else {
      this.status = "PARTIALLY_PAID";
    }
    this.touch(now);
  }

  reversePayment(
    paymentId: string,
    reversal: { reversedAt: Date; reversalJournalEntryId: string | null; reason: string },
    now: Date
  ) {
    if (this.status !== "PAID" && this.status !== "PARTIALLY_PAID") {
      throw new Error("Payments can only be reversed on paid or partially paid vendor bills");
    }
    const payment = this.payments.find((candidate) => candidate.id === paymentId);
    if (!payment) {
      throw new Error("The payment does not belong to this vendor bill");
    }
    if (payment.reversedAt) {
      throw new Error("The payment has already been reversed");
    }
    const external = this.allowsExternalSettlement;
    if (
      Boolean(payment.journalEntryId) !== Boolean(reversal.reversalJournalEntryId) ||
      (!payment.journalEntryId && !external)
    ) {
      throw new Error("The payment reversal must match the original payment's accounting evidence");
    }
    this.payments = this.payments.map((candidate) =>
      candidate.id === paymentId
        ? {
            ...candidate,
            reversedAt: reversal.reversedAt,
            reversalJournalEntryId: reversal.reversalJournalEntryId,
            reversalReason: reversal.reason,
          }
        : candidate
    );
    this.recalculateTotals();
    if (!this.hasActivePayments()) {
      this.status = external ? "APPROVED" : "POSTED";
    } else {
      this.status = this.totals.dueCents <= 0 ? "PAID" : "PARTIALLY_PAID";
    }
    this.touch(now);
  }

  hasActivePayments(): boolean {
    return activeBillPayments(this.payments).length > 0;
  }

  setPostedJournalEntry(entryId: string, now: Date) {
    this.postedJournalEntryId = entryId;
    this.touch(now);
  }

  setDuplicateRisk(
    params: { possibleDuplicateOfBillId?: string | null; duplicateScore?: number | null },
    now: Date
  ) {
    this.possibleDuplicateOfBillId = params.possibleDuplicateOfBillId ?? null;
    this.duplicateScore = params.duplicateScore ?? null;
    this.touch(now);
  }

  private ensureDraft() {
    if (this.status !== "DRAFT") {
      throw new Error("Vendor bill is not editable unless in draft");
    }
  }

  private recalculateTotals() {
    this.totals = calculateVendorBillTotals(this.lineItems, this.payments, this.amountScale);
  }

  private touch(now: Date) {
    this.updatedAt = now > this.updatedAt ? now : new Date(this.updatedAt.getTime() + 1);
  }
}
