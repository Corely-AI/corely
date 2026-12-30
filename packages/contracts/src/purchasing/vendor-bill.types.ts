import { z } from "zod";
import { localDateSchema, utcInstantSchema } from "../shared/local-date.schema";
import { PaymentEvidenceMethodSchema } from "../shared/payment-evidence-method.schema";
import {
  SubmittedSupplierInvoiceSchema,
  SupplierInvoiceScheduleExceptionsSchema,
} from "./supplier-invoice-details.schema";

export const VendorBillStatusSchema = z.enum([
  "DRAFT",
  "APPROVED",
  "POSTED",
  "PARTIALLY_PAID",
  "PAID",
  "VOID",
]);
export type VendorBillStatus = z.infer<typeof VendorBillStatusSchema>;

export const VendorBillMoneyBasisSchema = z.object({ wholeDongForVnd: z.boolean() });
export type VendorBillMoneyBasis = z.infer<typeof VendorBillMoneyBasisSchema>;

export const BillPaymentMethodSchema = PaymentEvidenceMethodSchema;
export type BillPaymentMethod = z.infer<typeof BillPaymentMethodSchema>;

export const VendorBillLineItemSchema = z.object({
  id: z.string(),
  description: z.string(),
  quantity: z.number().positive(),
  unitCostCents: z.number().int().safe().nonnegative(),
  category: z.string().optional(),
  glAccountId: z.string().optional(),
  taxCode: z.string().optional(),
  sortOrder: z.number().int().nonnegative().optional(),
});
export type VendorBillLineItemDto = z.infer<typeof VendorBillLineItemSchema>;

export const VendorBillTotalsSchema = z.object({
  subtotalCents: z.number().int().safe(),
  taxCents: z.number().int().safe(),
  totalCents: z.number().int().safe(),
  paidCents: z.number().int().safe(),
  dueCents: z.number().int().safe(),
});
export type VendorBillTotalsDto = z.infer<typeof VendorBillTotalsSchema>;

export const BillPaymentSchema = z.object({
  id: z.string(),
  vendorBillId: z.string(),
  amountCents: z.number().int().safe().positive(),
  currency: z.string(),
  paymentDate: localDateSchema,
  method: BillPaymentMethodSchema,
  reference: z.string().nullable().optional(),
  notes: z.string().nullable().optional(),
  recordedAt: utcInstantSchema,
  recordedByUserId: z.string().nullable().optional(),
  journalEntryId: z.string().nullable().optional(),
  /** Set when Purchasing reversed the payment journal; a reversed payment no longer counts. */
  reversedAt: utcInstantSchema.nullable().optional(),
  reversalJournalEntryId: z.string().nullable().optional(),
  reversalReason: z.string().nullable().optional(),
});
export type BillPaymentDto = z.infer<typeof BillPaymentSchema>;

export const VendorBillDtoSchema = z.object({
  workspaceId: z.string().nullable().optional(),
  id: z.string(),
  tenantId: z.string(),
  billNumber: z.string().nullable(),
  internalBillRef: z.string().nullable().optional(),
  status: VendorBillStatusSchema,
  sourceFilename: z.string().optional(),
  supplierLocked: z.boolean().optional(),
  supplierInvoiceDetails: SubmittedSupplierInvoiceSchema.optional(),
  scheduleExceptions: SupplierInvoiceScheduleExceptionsSchema.optional(),
  supplierPartyId: z.string().nullable(),
  supplierName: z.string().optional(),
  supplierContactPartyId: z.string().nullable().optional(),
  billDate: localDateSchema.nullable(),
  dueDate: localDateSchema.nullable(),
  currency: z.string().nullable(),
  amountScale: z.literal(0).nullable().optional(),
  pendingWholeDongBasis: z.boolean().optional(),
  paymentTerms: z.string().nullable().optional(),
  notes: z.string().nullable().optional(),
  lineItems: z.array(VendorBillLineItemSchema),
  totals: VendorBillTotalsSchema,
  createdAt: utcInstantSchema,
  updatedAt: utcInstantSchema,
  approvedAt: utcInstantSchema.nullable().optional(),
  postedAt: utcInstantSchema.nullable().optional(),
  voidedAt: utcInstantSchema.nullable().optional(),
  purchaseOrderId: z.string().nullable().optional(),
  postedJournalEntryId: z.string().nullable().optional(),
  paymentJournalEntryIds: z.array(z.string()).optional(),
  payments: z.array(BillPaymentSchema).optional(),
  possibleDuplicateOfBillId: z.string().nullable().optional(),
  duplicateScore: z.number().min(0).max(1).nullable().optional(),
  /**
   * True when the bill is posted on a statutory ledger owned by this workspace, so it is corrected
   * by reversing its journals (void with a reason, reverse payment) instead of being edited.
   * Only returned by the vendor-bill detail read.
   */
  correctionByReversal: z.boolean().optional(),
  allowsExternalSettlement: z.boolean().optional(),
});
export type VendorBillDto = z.infer<typeof VendorBillDtoSchema>;
